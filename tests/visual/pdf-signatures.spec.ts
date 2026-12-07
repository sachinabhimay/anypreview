import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/**
 * PDF signatures (E1b): the dialog's Draw, Type and Upload tabs, placed on the page as a stamp
 * (move, resize, delete), saved as a Stamp annotation with its description, and there on reopening.
 */

const samples = join(import.meta.dirname, '../../apps/demo/public/samples');
test.use({ viewport: { width: 1280, height: 900 } });

async function open(page: Page, file = 'report.pdf', query = '&mode=edit') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1&edit=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await page.waitForFunction(() => document.querySelector('.dp-pdf__page')?.getAttribute('data-state') === 'drawn', null, { timeout: 25_000 });
}
async function openEditing(page: Page) {
  await open(page);
  await page.waitForFunction(() => !!document.querySelector('.annotationEditorLayer'), null, { timeout: 10_000 });
}
const tool = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Editing tools' }).getByRole('radio', { name });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Add signature' });
const status = (page: Page) => page.locator('.dp-toolbar__status');
const placed = (page: Page) => page.locator('.annotationEditorLayer .stampEditor');
/** Encoding the picture and placing it can take seconds on slow (emulated) CI machines. */
const PLACE = { timeout: 20_000 };

async function save(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(status(page)).toHaveText('Saved');
}
function lastSaved(page: Page) {
  return page.evaluate(() => window.__edit.savedBase64).then((all) => Uint8Array.from(Buffer.from(all.at(-1)!, 'base64')));
}
/** Page 1's annotations and its figures' alt texts, as pdf.js reads them from saved bytes. */
async function inspect(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  const doc = await task.promise;
  const p = await doc.getPage(1);
  const annots = (await p.getAnnotations()) as Array<{ subtype: string; rect: number[] }>;
  const alts: string[] = [];
  const walk = (n: { role?: string; alt?: string; children?: unknown[] } | null) => {
    if (!n) return;
    if (n.alt) alts.push(n.alt);
    for (const c of n.children ?? []) walk(c as never);
  };
  walk((await p.getStructTree()) as never);
  await task.destroy();
  return { annots, alts };
}
/** Reopen saved bytes in the viewer, as a new file. */
async function reopen(page: Page, bytes: Uint8Array, query = '') {
  await page.route('**/samples/signed.pdf', (route) => route.fulfill({ body: Buffer.from(bytes), contentType: 'application/pdf' }));
  await open(page, 'signed.pdf', query);
}

async function drawSignature(page: Page) {
  const pad = dialog(page).getByRole('img', { name: /Sign here/ });
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 100);
  await page.mouse.down();
  for (let i = 1; i <= 16; i++) await page.mouse.move(box.x + 40 + i * 20, box.y + 100 + Math.sin(i) * 30);
  await page.mouse.up();
}

test('the Signature tool opens the dialog; Cancel and Escape go back to Select', async ({ page }) => {
  await openEditing(page);
  await tool(page, 'Signature').click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('tab', { name: 'Draw' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog(page).getByRole('button', { name: 'Add' })).toBeDisabled();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(tool(page, 'Select')).toHaveAttribute('aria-checked', 'true');

  await tool(page, 'Signature').click();
  // Arrow keys move between the tabs.
  await dialog(page).getByRole('tab', { name: 'Draw' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(dialog(page).getByRole('tab', { name: 'Type' })).toBeFocused();
  await expect(dialog(page).getByRole('tab', { name: 'Type' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(tool(page, 'Select')).toHaveAttribute('aria-checked', 'true');
  await expect(placed(page)).toHaveCount(0);
  await expect(status(page)).toHaveText('');
});

test('draw: the signature is placed like a stamp, saved with its description, and there on reopening', async ({ page }) => {
  await openEditing(page);
  await tool(page, 'Signature').click();
  await drawSignature(page);
  await dialog(page).getByRole('textbox', { name: 'Description' }).fill('Signature of Ada Lovelace');
  await dialog(page).getByRole('button', { name: 'Add' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(placed(page).locator('canvas')).toBeVisible(PLACE);
  await expect(status(page)).toHaveText('Unsaved changes');
  await expect(tool(page, 'Signature')).toHaveAttribute('aria-checked', 'true');

  // Signature-sized: about a third of the page wide, wider than tall.
  const pageBox = (await page.locator('.dp-pdf__page').first().boundingBox())!;
  const sig = (await placed(page).boundingBox())!;
  expect(sig.width / pageBox.width).toBeGreaterThan(0.2);
  expect(sig.width / pageBox.width).toBeLessThan(0.4);
  expect(sig.width).toBeGreaterThan(sig.height);

  await tool(page, 'Select').click();
  await save(page);
  const bytes = await lastSaved(page);
  const original = readFileSync(join(samples, 'report.pdf'));
  expect(Buffer.from(bytes.subarray(0, original.length)).equals(original)).toBe(true); // incremental update
  const { annots, alts } = await inspect(bytes);
  expect(annots.map((a) => a.subtype)).toContain('Stamp');
  expect(alts).toContain('Signature of Ada Lovelace');

  // Reopened, the signature is drawn on the page.
  await reopen(page, bytes);
  await expect(page.locator('.annotationLayer .stampAnnotation')).toHaveCount(1);
});

test('type: the name becomes the signature and, by default, its description', async ({ page }) => {
  await openEditing(page);
  await tool(page, 'Signature').click();
  await dialog(page).getByRole('tab', { name: 'Type' }).click();
  await dialog(page).getByRole('textbox', { name: 'Name' }).fill('Grace Hopper');
  await expect(dialog(page).getByRole('textbox', { name: 'Description' })).toHaveAttribute('placeholder', 'Grace Hopper');
  await dialog(page).getByRole('button', { name: 'Add' }).click();
  await expect(placed(page).locator('canvas')).toBeVisible(PLACE);
  await tool(page, 'Select').click();
  await save(page);
  const bytes = await lastSaved(page);
  const { annots, alts } = await inspect(bytes);
  expect(annots.filter((a) => a.subtype === 'Stamp')).toHaveLength(1);
  expect(alts).toContain('Grace Hopper');
  await reopen(page, bytes);
  await expect(page.locator('.annotationLayer .stampAnnotation')).toHaveCount(1);
});

test('upload: an image file becomes the signature', async ({ page }) => {
  await openEditing(page);
  await tool(page, 'Signature').click();
  await dialog(page).getByRole('tab', { name: 'Upload' }).click();
  // Only raster images are taken (they are redrawn as a PNG); anything else leaves Add disabled.
  await dialog(page).getByLabel('Image of your signature').setInputFiles({ name: 'sig.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>') });
  await expect(dialog(page).getByRole('button', { name: 'Add' })).toBeDisabled();
  await dialog(page).getByLabel('Image of your signature').setInputFiles(join(samples, 'landscape.png'));
  await expect(dialog(page).locator('img')).toBeVisible();
  await dialog(page).getByRole('textbox', { name: 'Description' }).fill('Company seal');
  await dialog(page).getByRole('button', { name: 'Add' }).click();
  await expect(placed(page).locator('canvas')).toBeVisible(PLACE);
  await tool(page, 'Select').click();
  await save(page);
  const bytes = await lastSaved(page);
  const { annots, alts } = await inspect(bytes);
  expect(annots.map((a) => a.subtype)).toContain('Stamp');
  expect(alts).toContain('Company seal');
  await reopen(page, bytes);
  await expect(page.locator('.annotationLayer .stampAnnotation')).toHaveCount(1);
});

test('a placed signature can be deleted (and undone), moved and resized with the keyboard', async ({ page }) => {
  await openEditing(page);
  await tool(page, 'Signature').click();
  await dialog(page).getByRole('tab', { name: 'Type' }).click();
  await dialog(page).getByRole('textbox', { name: 'Name' }).fill('Ada');
  await dialog(page).getByRole('button', { name: 'Add' }).click();
  const sig = placed(page);
  await expect(sig.locator('canvas')).toBeVisible(PLACE);

  // Delete removes it; undo brings it back.
  await sig.focus();
  await page.keyboard.press('Delete');
  await expect(placed(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(sig.locator('canvas')).toBeVisible();

  // Move: arrow keys on the selected signature (the keyboard alternative to dragging).
  await sig.focus();
  const before = (await sig.boundingBox())!;
  // pdf.js's big step: Shift+Arrow on a Mac, Ctrl+Arrow elsewhere.
  const big = (await page.evaluate(() => navigator.platform)).startsWith('Mac') ? 'Shift+ArrowRight' : 'Control+ArrowRight';
  for (let i = 0; i < 5; i++) await page.keyboard.press(big);
  await expect.poll(async () => (await sig.boundingBox())!.x).toBeGreaterThan(before.x + 20);

  // Resize with the keyboard: Enter focuses the first handle (top left), arrows move it.
  const width = (await sig.boundingBox())!.width;
  await sig.focus();
  await page.keyboard.press('Enter');
  await expect(sig.locator('.resizer.topLeft')).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press(big.replace('Right', 'Left'));
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await sig.boundingBox())!.width).toBeGreaterThan(width + 20);
});

test('the Image tool places a chosen picture the same way', async ({ page }) => {
  await openEditing(page);
  const chooser = page.waitForEvent('filechooser');
  await tool(page, 'Image').click();
  await (await chooser).setFiles(join(samples, 'landscape.png'));
  await expect(placed(page).locator('canvas')).toBeVisible(PLACE);
  await tool(page, 'Select').click();
  await save(page);
  expect((await inspect(await lastSaved(page))).annots.map((a) => a.subtype)).toContain('Stamp');
});

test('signature dialog', async ({ page }) => {
  await openEditing(page);
  await tool(page, 'Signature').click();
  await drawSignature(page);
  await expect(dialog(page)).toHaveScreenshot('pdf-signature-dialog.png');
});

for (const theme of ['light', 'dark']) {
  test(`axe · ${theme} · the dialog's three tabs`, async ({ page }, info) => {
    test.skip(info.project.name !== 'chromium', 'axe results do not depend on the engine; run once');
    await page.goto(`/harness.html?file=${encodeURIComponent('/samples/report.pdf')}&theme=${theme}&toolbar=1&edit=1&mode=edit`);
    await page.waitForFunction(() => !!document.querySelector('.annotationEditorLayer'), null, { timeout: 25_000 });
    await tool(page, 'Signature').click();
    await page.evaluate(axe.source);
    for (const name of ['Draw', 'Type', 'Upload']) {
      await dialog(page).getByRole('tab', { name }).click();
      const r = await page.evaluate(() => (window as unknown as { axe: typeof axe }).axe.run('.dp-sigdialog'));
      expect(r.violations.map((v) => `${name} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    }
  });
}
