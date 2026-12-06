import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** PDF annotation tools (E1b): pdf.js's editors on our pages, one undo history, saved into the file. */

const samples = join(import.meta.dirname, '../../apps/demo/public/samples');
test.use({ viewport: { width: 1280, height: 900 } });

async function open(page: Page, file = 'report.pdf', query = '&mode=edit') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1&edit=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await page.waitForFunction(() => document.querySelector('.dp-pdf__page')?.getAttribute('data-state') === 'drawn', null, { timeout: 25_000 });
  await page.waitForFunction(() => !!document.querySelector('.annotationEditorLayer'), null, { timeout: 10_000 });
}
const tool = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Editing tools' }).getByRole('radio', { name });
const status = (page: Page) => page.locator('.dp-toolbar__status');
const firstPage = (page: Page) => page.locator('.dp-pdf__page').first();

/** Annotation subtypes (and contents) on page 1 of the last saved file. */
async function savedAnnotations(page: Page) {
  const b64 = (await page.evaluate(() => window.__edit.savedBase64)).at(-1)!;
  const bytes = Uint8Array.from(Buffer.from(b64, 'base64'));
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  const doc = await task.promise;
  const list = (await (await doc.getPage(1)).getAnnotations()).map((a: { subtype: string; contentsObj?: { str: string } }) => ({ subtype: a.subtype, text: a.contentsObj?.str ?? '' }));
  await task.destroy();
  return { list, bytes };
}
async function save(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(status(page)).toHaveText('Saved');
}
async function drawStroke(page: Page) {
  const box = (await firstPage(page).boundingBox())!;
  await page.mouse.move(box.x + 150, box.y + 500);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 150 + i * 20, box.y + 500 + (i % 2) * 15);
  await page.mouse.up();
}

test('tools show in Editing mode for any PDF, with Select chosen', async ({ page }) => {
  await open(page, 'report.pdf', '');
  await expect(page.getByRole('radiogroup', { name: 'Editing tools' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Mode' }).selectOption('edit');
  const group = page.getByRole('radiogroup', { name: 'Editing tools' });
  await expect(group.getByRole('radio')).toHaveText(['', '', '', '', '', '']);
  await expect(group.getByRole('radio')).toHaveCount(6);
  await expect(tool(page, 'Select')).toHaveAttribute('aria-checked', 'true');
  await tool(page, 'Draw').click();
  await expect(tool(page, 'Draw')).toHaveAttribute('aria-checked', 'true');
  await expect(tool(page, 'Select')).toHaveAttribute('aria-checked', 'false');
});

test('drawing adds an ink annotation, saved as an incremental update', async ({ page }) => {
  await open(page);
  await tool(page, 'Draw').click();
  await drawStroke(page);
  await expect(status(page)).toHaveText('Unsaved changes');
  await tool(page, 'Select').click();
  await save(page);
  const { list, bytes } = await savedAnnotations(page);
  expect(list.map((a) => a.subtype)).toContain('Ink');
  const original = readFileSync(join(samples, 'report.pdf'));
  expect(Buffer.from(bytes.subarray(0, original.length)).equals(original)).toBe(true);
});

test('free text: click, type, and it is saved with its text', async ({ page }) => {
  await open(page);
  await tool(page, 'Text').click();
  const box = (await firstPage(page).boundingBox())!;
  await page.mouse.click(box.x + 200, box.y + 650);
  await page.keyboard.type('Reviewed by Ada');
  await page.keyboard.press('Escape');
  await tool(page, 'Select').click();
  await expect(status(page)).toHaveText('Unsaved changes');
  await save(page);
  const { list } = await savedAnnotations(page);
  expect(list).toContainEqual({ subtype: 'FreeText', text: 'Reviewed by Ada' });
});

test('highlight: selecting text with the tool highlights it', async ({ page }) => {
  await open(page);
  await tool(page, 'Highlight').click();
  const span = page.locator('.textLayer span', { hasText: 'Try selecting this text' }).first();
  const r = (await span.boundingBox())!;
  await page.mouse.move(r.x + 2, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width - 2, r.y + r.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(status(page)).toHaveText('Unsaved changes');
  await tool(page, 'Select').click();
  await save(page);
  expect((await savedAnnotations(page)).list.map((a) => a.subtype)).toContain('Highlight');
});

test('undo removes the annotation; undoing everything is clean and saves the original', async ({ page }) => {
  await open(page);
  await tool(page, 'Draw').click();
  await drawStroke(page);
  await tool(page, 'Select').click();
  const undo = page.getByRole('button', { name: 'Undo' });
  while (await undo.isEnabled()) await undo.click();
  await expect(page.locator('.canvasWrapper svg path')).toHaveCount(0);
  await expect(status(page)).toHaveText('');
  await page.locator('.dp-body').focus();
  await page.keyboard.press('ControlOrMeta+s');
  await expect(status(page)).toHaveText('Saved');
  const saved = Uint8Array.from(Buffer.from((await page.evaluate(() => window.__edit.savedBase64)).at(-1)!, 'base64'));
  expect(Buffer.from(saved).equals(readFileSync(join(samples, 'report.pdf')))).toBe(true);
});

test('forms and annotations share one undo history, newest first', async ({ page }) => {
  await open(page, 'form.pdf');
  await page.locator('.annotationLayer [data-element-id="9R"]').fill('Grace Hopper');
  await tool(page, 'Draw').click();
  await drawStroke(page);
  await tool(page, 'Select').click();
  const undo = page.getByRole('button', { name: 'Undo' });
  // The drawing goes first (one or two steps: the stroke, then the finished drawing).
  while ((await page.locator('.canvasWrapper svg path').count()) > 0) await undo.click();
  await expect(page.locator('.annotationLayer [data-element-id="9R"]')).toHaveValue('Grace Hopper');
  await undo.click();
  await expect(page.locator('.annotationLayer [data-element-id="9R"]')).toHaveValue('Ada Lovelace');
});

test('Viewing mode hides the tools and goes back to selecting', async ({ page }) => {
  await open(page);
  await tool(page, 'Draw').click();
  await page.getByRole('combobox', { name: 'Mode' }).selectOption('view');
  await expect(page.getByRole('radiogroup', { name: 'Editing tools' })).toHaveCount(0);
  await expect(page.locator('.dp-pdf')).toHaveAttribute('data-tool', 'select');
});
