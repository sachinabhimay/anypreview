import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** PDF form filling (E1a): fields fill in, undo and redo, and saving as an incremental update. */

const samples = join(import.meta.dirname, '../../apps/demo/public/samples');

async function open(page: Page, file: string, query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await page.waitForFunction(() => document.querySelector('.dp-pdf__page')?.getAttribute('data-state') === 'drawn', null, { timeout: 25_000 });
}
const field = (page: Page, id: string) => page.locator(`.annotationLayer [data-element-id="${id}"]`);
const status = (page: Page) => page.locator('.dp-toolbar__status');

/** Field values of a saved PDF, read back with pdf.js. */
async function fieldValues(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  const doc = await task.promise;
  const fields = (await doc.getFieldObjects()) as Map<string, Array<{ value?: unknown }>>;
  const value = (name: string) => fields.get(name)?.find((f) => f.value !== undefined)?.value;
  const out = { name: value('name'), agree: value('agree'), size: value('size'), country: value('country') };
  await task.destroy();
  return out;
}
const savedBytes = async (page: Page, i = 0) => Uint8Array.from(Buffer.from((await page.evaluate(() => window.__edit.savedBase64))[i]!, 'base64'));

test('without editing, form fields stay part of the page image', async ({ page }) => {
  await open(page, 'form.pdf');
  await expect(page.locator('.annotationLayer input')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Mode' })).toHaveCount(0);
});

test('a PDF without a form can still be edited (annotations), with no fields to fill', async ({ page }) => {
  await open(page, 'report.pdf', '&edit=1');
  await expect(page.getByRole('combobox', { name: 'Mode' })).toHaveValue('view');
  await expect(page.locator('.annotationLayer input')).toHaveCount(0);
});

test('fields can be filled in Viewing mode; each change is one undo step', async ({ page }) => {
  await open(page, 'form.pdf', '&edit=1');
  await expect(page.getByRole('combobox', { name: 'Mode' })).toHaveValue('view');
  await field(page, '9R').fill('Grace Hopper');
  await field(page, '10R').check();
  await field(page, '14R').check();
  await field(page, '15R').selectOption('Japan');
  await expect(status(page)).toHaveText('Unsaved changes');
  // Name, check box, the radio group (three buttons at once) and the list: four steps.
  await expect.poll(() => page.evaluate(() => window.__edit.changes)).toEqual(['edit:1', 'edit:1', 'edit:3', 'edit:1']);
  // Save shows while there are changes, even in Viewing mode.
  await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();
});

test('undo and redo put field values back', async ({ page }) => {
  await open(page, 'form.pdf', '&edit=1&mode=edit');
  await field(page, '9R').fill('Grace Hopper');
  await field(page, '14R').check();
  const undo = page.getByRole('button', { name: 'Undo' });
  await undo.click();
  await expect(field(page, '13R')).toBeChecked();
  await expect(field(page, '14R')).not.toBeChecked();
  await undo.click();
  await expect(field(page, '9R')).toHaveValue('Ada Lovelace');
  await expect(status(page)).toHaveText('');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(field(page, '9R')).toHaveValue('Grace Hopper');
});

test('saving appends the changes to the original file, which reopens with the new values', async ({ page }) => {
  await open(page, 'form.pdf', '&edit=1');
  await field(page, '9R').fill('Grace Hopper');
  await field(page, '10R').check();
  await field(page, '14R').check();
  await field(page, '15R').selectOption('Japan');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(status(page)).toHaveText('Saved');

  const original = new Uint8Array(readFileSync(join(samples, 'form.pdf')));
  const saved = await savedBytes(page);
  // An incremental update: the original bytes come first, unchanged.
  expect(saved.length).toBeGreaterThan(original.length);
  expect(Buffer.from(saved.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true);
  expect(await fieldValues(saved)).toEqual({ name: 'Grace Hopper', agree: 'Yes', size: 'L', country: 'Japan' });
  expect(await fieldValues(original)).toEqual({ name: 'Ada Lovelace', agree: 'Off', size: 'M', country: 'Germany' });
});

test('saving with every change undone returns the original bytes', async ({ page }) => {
  await open(page, 'form.pdf', '&edit=1&mode=edit');
  await field(page, '9R').fill('Temporary');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(status(page)).toHaveText('');
  await page.locator('.dp-body').focus();
  await page.keyboard.press('ControlOrMeta+s');
  await expect(status(page)).toHaveText('Saved');
  const original = readFileSync(join(samples, 'form.pdf'));
  expect(Buffer.from(await savedBytes(page)).equals(original)).toBe(true);
});
