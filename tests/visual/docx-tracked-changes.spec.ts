import { expect, test, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { docxText, parseDocx, revisionView } from '../../packages/core/src/index';
// @ts-expect-error -- plain JS module without types
import { buildTrackedChangesDocx } from '../../apps/demo/scripts/docx-sample.mjs';

/**
 * Word tracked changes (E4C): the four markup modes (text, decorations, pages), and accepting and
 * rejecting changes as saved edits with undo, checked on the saved file.
 */

test.use({ viewport: { width: 1280, height: 900 } });
const bytes: Uint8Array = buildTrackedChangesDocx();

async function open(page: Page, query = '') {
  await page.route('**/samples/tracked.docx', (route) => route.fulfill({ body: Buffer.from(bytes), contentType: 'application/octet-stream' }));
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/tracked.docx')}&theme=light${query}`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp)).toMatchObject({ status: 'loaded', kind: 'docx' });
  await expect(page.locator('.dp-docx__page').first()).toBeVisible();
}
const openEditing = (page: Page) => open(page, '&toolbar=1&edit=1&mode=edit');
const mode = (page: Page) => page.getByRole('combobox', { name: 'Markup' });
const pages = (page: Page) => page.locator('.dp-docx__page');
const para = (page: Page, text: string) => page.locator('.dp-docx__page .dp-docx__p', { hasText: text });
/** The text of the drawn pages, paragraph by paragraph. */
const shownText = (page: Page) => page.locator('.dp-docx__page .dp-docx__p').allTextContents();

async function saved(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.dp-toolbar__status')).toHaveText('Saved');
  const b64 = (await page.evaluate(() => window.__edit.savedBase64)).at(-1)!;
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}
const xmlOf = (b: Uint8Array) => strFromU8(unzipSync(b)['word/document.xml']!);

test('Simple Markup by default: final text and change bars; a bar shows All Markup', async ({ page }) => {
  await open(page);
  await expect(mode(page)).toHaveValue('simple');
  const text = await shownText(page);
  expect(text).toContain('The term is eighteen months.');
  expect(text.some((t) => t.includes('Removed paragraph'))).toBe(false);
  await expect(page.locator('.dp-docx__page ins, .dp-docx__page del')).toHaveCount(0);
  const bar = page.locator('.dp-docx__page .dp-docx__block[data-changed]', { hasText: 'The term is' });
  await expect(bar).toBeVisible();
  // Click the bar, in the margin left of the paragraph.
  await bar.click({ position: { x: -19, y: 5 }, force: true });
  await expect(mode(page)).toHaveValue('all');
});

test('All Markup: insertions underlined, deletions struck, colour per author, moves doubled', async ({ page }) => {
  await open(page);
  await mode(page).selectOption('all');
  const term = para(page, 'The term is').first();
  await expect(term).toHaveText(/The term is twelveeighteen months\./);
  const del = term.locator('del', { hasText: 'twelve' });
  const ins = term.locator('ins', { hasText: 'eighteen' });
  await expect(del).toHaveCSS('text-decoration-line', 'line-through');
  await expect(ins).toHaveCSS('text-decoration-line', 'underline');
  await expect(del).toHaveAttribute('title', /Deleted · Alice Editor/);
  // Alice's and Bob's changes are drawn in different colours.
  const alice = await ins.evaluate((el) => getComputedStyle(el).color);
  const bob = await para(page, 'Payment is due').locator('ins').evaluate((el) => getComputedStyle(el).color);
  expect(alice).not.toBe(bob);
  await expect(para(page, 'Destination').locator('ins')).toHaveCSS('text-decoration-style', 'double');
  await expect(page.locator('.dp-docx__page tr[data-rev]')).toHaveCount(2);
  await expect(page.locator('.dp-docx__block[data-changed]').first()).toBeVisible();
});

test('No Markup and Original: the text as accepted and as rejected, matching extractText', async ({ page }) => {
  await open(page);
  const doc = parseDocx(bytes, { revisions: true });
  for (const [m, expected, absent] of [
    ['final', 'The term is eighteen months.', 'Old row'],
    ['original', 'The term is twelve months.', 'New row'],
  ] as const) {
    await mode(page).selectOption(m);
    const text = await shownText(page);
    expect(text).toContain(expected);
    expect(text).not.toContain(absent);
    await expect(page.locator('.dp-docx__page ins, .dp-docx__page del, .dp-docx__block[data-changed]')).toHaveCount(0);
    // What extractText reads for the mode is what the pages draw.
    const drawn = (await page.locator('.dp-docx__page .dp-docx__p').allTextContents()).join(' ').replace(/\s+/g, ' ');
    for (const line of docxText(revisionView(doc, m)).split('\n').filter((l) => l.trim())) expect(drawn).toContain(line.replace(/\s+/g, ' ').trim());
  }
  await expect(para(page, 'Split here, joined on reject.')).toHaveCount(1);
  await expect(para(page, 'Centred now')).not.toHaveCSS('text-align', 'center');
});

test('pages follow the mode: deleted paragraphs take pages in Original, not in No Markup', async ({ page }) => {
  await open(page);
  await mode(page).selectOption('original');
  await expect.poll(() => pages(page).count()).toBeGreaterThan(1);
  const original = await pages(page).count();
  await mode(page).selectOption('final');
  await expect.poll(() => pages(page).count()).toBeLessThan(original);
});

test('accept one change and reject another, saved; undo puts them back', async ({ page }) => {
  await openEditing(page);
  await mode(page).selectOption('all');
  // Accept Bob's insertion.
  await para(page, 'Payment is due').locator('ins').click();
  const card = page.getByRole('dialog', { name: 'Tracked change' });
  await expect(card).toContainText('Inserted');
  await expect(card).toContainText('Bob Reviewer');
  await card.getByRole('button', { name: 'Accept' }).click();
  await expect(card).toHaveCount(0);
  await expect(para(page, 'Payment is due').locator('ins')).toHaveCount(0);
  await expect(para(page, 'Payment is due within 30 days after delivery.')).toHaveCount(1);
  // Reject Alice's deletion, from the keyboard.
  await para(page, 'The term is').locator('del').focus();
  await page.keyboard.press('Enter');
  await expect(card.getByRole('button', { name: 'Accept' })).toBeFocused();
  await card.getByRole('button', { name: 'Reject' }).click();
  await expect(para(page, 'The term is twelveeighteen months.').locator('del')).toHaveCount(0);

  const file = await saved(page);
  const xml = xmlOf(file);
  expect(xml).toContain('<w:t xml:space="preserve">twelve</w:t>');
  expect(xml).not.toContain('within 30 days </w:t></w:r></w:ins>');
  const again = parseDocx(file, { revisions: true });
  expect(again.revisions!.length).toBe(parseDocx(bytes, { revisions: true }).revisions!.length - 2);
  expect(docxText(revisionView(again, 'final'))).toContain('The term is twelveeighteen months.');

  // Undo both: the changes are back, and the file saves as it was.
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(para(page, 'The term is').locator('del')).toHaveCount(1);
  await expect(para(page, 'Payment is due').locator('ins')).toHaveCount(1);
  expect(Buffer.from(await saved(page)).equals(Buffer.from(bytes))).toBe(true);
});

test('Accept all and Reject all: saved files with no changes left, read as No Markup and Original', async ({ page }) => {
  const doc = parseDocx(bytes, { revisions: true });
  for (const [button, view] of [['Accept all', 'final'], ['Reject all', 'original']] as const) {
    await openEditing(page);
    await page.getByRole('button', { name: button }).click();
    await expect(page.getByRole('button', { name: button })).toHaveCount(0);
    await expect(page.locator('.dp-docx__block[data-changed]')).toHaveCount(0);
    const again = parseDocx(await saved(page), { revisions: true });
    expect(again.revisions).toEqual([]);
    expect(docxText(again)).toBe(docxText(revisionView(doc, view)));
  }
});

test('moves are accepted together; Viewing mode shows the card without Accept', async ({ page }) => {
  await openEditing(page);
  await mode(page).selectOption('all');
  await para(page, 'Destination').locator('ins').click();
  await page.getByRole('dialog', { name: 'Tracked change' }).getByRole('button', { name: 'Accept' }).click();
  await expect(para(page, 'Moved sentence. Stays here.')).toHaveCount(0);
  await expect(para(page, 'Stays here.').locator('del')).toHaveCount(0);

  await open(page);
  await mode(page).selectOption('all');
  await para(page, 'Destination').locator('ins').click();
  const card = page.getByRole('dialog', { name: 'Tracked change' });
  await expect(card).toContainText('Moved here');
  await expect(card.getByRole('button', { name: 'Accept' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
});
