import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from './fixtures/test';
import { parseDocx, type Block, type DocxDocument, type Paragraph } from '../../packages/core/src/index';

/** Word editing (E4a, E4b): paragraphs open in an editor over the page; saving patches only them. */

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
/** Caret after the n-th character of the open editor's text (the list marker not counted). */
const caretAt = (page: Page, n: number) =>
  page.evaluate((n) => {
    const el = document.activeElement!;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (t.parentElement?.closest('[data-marker]')) continue;
      const len = t.textContent!.length;
      if (n <= len) {
        const r = document.createRange();
        r.setStart(t, n);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(r);
        return;
      }
      n -= len;
    }
  }, n);
async function savedDoc(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(status(page)).toHaveText('Saved');
  const b64 = (await page.evaluate(() => window.__edit.savedBase64)).at(-1)!;
  return parseDocx(Uint8Array.from(Buffer.from(b64, 'base64')));
}
const savedTexts = async (page: Page) => paragraphs(await savedDoc(page)).map(plain);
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

test('Shift+Enter adds a line break', async ({ page }) => {
  await open(page);
  await para(page, 'Ship presentation previews').click();
  await toEnd(page);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('(in Q3)');
  await page.keyboard.press('Escape');
  const after = await savedTexts(page);
  expect(after.filter((t) => t.startsWith('Ship'))).toEqual(['Ship presentation previews\n(in Q3)']);
});

test('Enter splits the paragraph at the caret, and the new one opens', async ({ page }) => {
  await open(page);
  await para(page, 'Open time is under one second').click();
  await caretAt(page, 'Open time'.length);
  await page.keyboard.press('Enter');
  await expect(editor(page)).toHaveText(/^\S*\s*is under one second for typical files\.$/);
  await page.keyboard.type('It');
  await page.keyboard.press('Escape');
  await expect(para(page, 'It is under one second')).toBeVisible();

  const before = originalTexts();
  const after = await savedTexts(page);
  expect(after.length).toBe(before.length + 1);
  const i = after.indexOf('Open time');
  expect(after[i + 1]).toBe('It is under one second for typical files.');
});

test('Backspace at the start joins the paragraph before; Delete at the end joins the next', async ({ page }) => {
  await open(page);
  const before = originalTexts();
  const i = before.findIndex((t) => t.startsWith('Ship presentation previews'));
  const [first, second, third] = [before[i]!, before[i + 1]!, before[i + 2]!];

  await para(page, second).click();
  await caretAt(page, 0);
  await page.keyboard.press('Backspace');
  await expect(editor(page)).toHaveText(new RegExp(`${first}${second}$`));
  await toEnd(page);
  await page.keyboard.press('Delete');
  await expect(editor(page)).toHaveText(new RegExp(`${first}${second}${third}$`));
  await page.keyboard.press('Escape');

  const after = await savedTexts(page);
  expect(after.length).toBe(before.length - 2);
  expect(after[i]).toBe(first + second + third);
});

test('bold, italic and underline from the keyboard and the formatting bar', async ({ page }) => {
  await open(page);
  await para(page, 'Open time is under one second').click();
  const bar = page.getByRole('toolbar', { name: 'Text formatting' });
  await expect(bar).toBeVisible();
  await caretAt(page, 0);
  // Select "Open time".
  for (let n = 0; n < 'Open time'.length; n++) await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ControlOrMeta+b');
  await expect(bar.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: 'Underline' }).click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);

  const doc = await savedDoc(page);
  const p = paragraphs(doc).find((q) => plain(q).startsWith('Open time'))!;
  expect(plain(p)).toBe('Open time is under one second for typical files.');
  const texts = p.inlines.filter((x) => x.type === 'text');
  const head = texts.filter((x) => x.style.bold);
  expect(head.map((x) => x.text).join('')).toBe('Open time');
  expect(head.every((x) => x.style.underline === 'single')).toBe(true);
  expect(texts.filter((x) => !x.style.bold).every((x) => !x.style.underline)).toBe(true);
});

test('turning bold and underline off again on formatted text', async ({ page }) => {
  await open(page);
  const select = async (n: number) => {
    await caretAt(page, 0);
    for (let i = 0; i < n; i++) await page.keyboard.press('Shift+ArrowRight');
  };
  await para(page, 'Open time is under one second').click();
  await select('Open time'.length);
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.press('ControlOrMeta+u');
  await page.keyboard.press('Escape');
  // Reopen: "Open time" is now a bold, underlined run; take both off "Open".
  await para(page, 'Open time is under one second').click();
  await select('Open'.length);
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.press('ControlOrMeta+u');
  await page.keyboard.press('Escape');

  const p = paragraphs(await savedDoc(page)).find((q) => plain(q).startsWith('Open time'))!;
  const texts = p.inlines.filter((x) => x.type === 'text');
  expect(texts.filter((x) => x.style.bold).map((x) => x.text).join('')).toBe(' time');
  expect(texts.filter((x) => x.style.underline).map((x) => x.text).join('')).toBe(' time');
  expect(plain(p)).toBe('Open time is under one second for typical files.');
});

test('undo after a split puts the one paragraph back', async ({ page }) => {
  await open(page);
  await para(page, 'Open time is under one second').click();
  await caretAt(page, 'Open time'.length);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(status(page)).toHaveText('Unsaved changes');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(para(page, 'Open time is under one second')).toBeVisible();
  await expect(status(page)).toHaveText('');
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

test('keyboard: Tab reaches editable paragraphs, Enter opens one', async ({ page }) => {
  await open(page);
  // Paragraphs join the tab order once editing is ready; focus() before that does nothing, and
  // Enter would go to the page (W-TABFOCUS). Wait for the paragraph to take the focus first.
  const target = para(page, 'Open time is under one second');
  await expect(target).toHaveAttribute('tabindex', '0');
  await expect(async () => {
    await target.focus();
    await expect(target).toBeFocused({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toContainText('Open time is under one second');
  await page.keyboard.type(' Typed.');
  await page.keyboard.press('Escape');
  await expect(para(page, 'Typed.')).toBeVisible();
});

test('paragraphs with links are not editable yet; Viewing mode edits nothing', async ({ page }) => {
  await open(page);
  await para(page, 'Read more at').click();
  await expect(editor(page)).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Mode' }).selectOption('view');
  await para(page, 'Open time is under one second').click();
  await expect(editor(page)).toHaveCount(0);
});
