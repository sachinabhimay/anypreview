import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { parseDocx, type Block, type DocxDocument, type Paragraph } from '../../packages/core/src/index';

/** Word text editing (E4a): paragraphs open in an editor over the page; saving patches only them. */

test.use({ viewport: { width: 1280, height: 900 } });
const samples = join(import.meta.dirname, '../../apps/demo/public/samples');

async function open(page: Page, query = '&mode=edit') {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/report.docx')}&theme=light&toolbar=1&edit=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await expect(page.locator('.dp-docx__page').first()).toBeVisible();
}
const para = (page: Page, text: string) => page.locator('.dp-docx__page .dp-docx__p', { hasText: text }).first();
const editor = (page: Page) => page.getByRole('textbox', { name: 'Paragraph text' });
const status = (page: Page) => page.locator('.dp-toolbar__status');
/** Caret to the end of the open editor (End does not move it on macOS). */
const toEnd = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement!;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
  });

function paragraphs(doc: DocxDocument): Paragraph[] {
  const out: Paragraph[] = [];
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.type === 'paragraph') out.push(b);
      else if (b.type === 'table') for (const row of b.rows) for (const cell of row.cells) walk(cell.blocks);
    }
  };
  for (const s of doc.sections) walk(s.blocks);
  return out;
}
const plain = (p: Paragraph) => p.inlines.map((i) => (i.type === 'text' ? i.text : i.type === 'tab' ? '\t' : i.type === 'break' ? '\n' : '')).join('');
async function savedTexts(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(status(page)).toHaveText('Saved');
  const b64 = (await page.evaluate(() => window.__edit.savedBase64)).at(-1)!;
  return paragraphs(parseDocx(Uint8Array.from(Buffer.from(b64, 'base64')))).map(plain);
}
const originalTexts = () => paragraphs(parseDocx(new Uint8Array(readFileSync(join(samples, 'report.docx'))))).map(plain);

test('click a paragraph, type, and only that paragraph changes in the saved file', async ({ page }) => {
  await open(page);
  await para(page, 'Open time is under one second').click();
  await expect(editor(page)).toBeFocused();
  await toEnd(page);
  await page.keyboard.type(' Even on phones.');
  await page.keyboard.press('Escape');
  await expect(editor(page)).toHaveCount(0);
  await expect(para(page, 'Even on phones.')).toBeVisible();
  await expect(status(page)).toHaveText('Unsaved changes');

  const before = originalTexts();
  const after = await savedTexts(page);
  expect(after.length).toBe(before.length);
  expect(after.filter((t, i) => t !== before[i])).toEqual(['Open time is under one second for typical files. Even on phones.']);
});

test('Enter moves to the next paragraph; Shift+Enter adds a line break', async ({ page }) => {
  await open(page);
  await para(page, 'Ship presentation previews').click();
  await toEnd(page);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('(in Q3)');
  await page.keyboard.press('Enter');
  await expect(editor(page)).toContainText('Slide masters and layouts');
  await page.keyboard.press('Escape');
  const after = await savedTexts(page);
  expect(after.filter((t) => t.startsWith('Ship'))).toEqual(['Ship presentation previews\n(in Q3)']);
});

test('undo puts the paragraph back', async ({ page }) => {
  await open(page);
  await para(page, 'Open time is under one second').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Replaced');
  await page.keyboard.press('Escape');
  await expect(para(page, 'Replaced')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(para(page, 'Open time is under one second')).toBeVisible();
  await expect(status(page)).toHaveText('');
});

test('pasting inserts plain text', async ({ page }) => {
  await open(page);
  // Put text on the clipboard with a real copy (Firefox ignores clipboard data on scripted events).
  await page.evaluate(() => {
    const t = document.createElement('textarea');
    t.id = 'scratch';
    t.value = ' Pasted';
    document.body.append(t);
  });
  await page.locator('#scratch').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+c');
  await para(page, 'Open time is under one second').click();
  await toEnd(page);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(editor(page)).toContainText('typical files. Pasted');
  await expect(editor(page).locator('b')).toHaveCount(0);
});

test('paragraphs with links are not editable yet; Viewing mode edits nothing', async ({ page }) => {
  await open(page);
  await para(page, 'Read more at').click();
  await expect(editor(page)).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Mode' }).selectOption('view');
  await para(page, 'Open time is under one second').click();
  await expect(editor(page)).toHaveCount(0);
});
