import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from './fixtures/test';

/**
 * Word 97–2003 (.doc, WD97): read into the Word model and laid out by the Word renderer. DOM
 * assertions first; the demo sample is LibreOffice's .doc of report.docx (make-samples.mjs).
 */

const root = join(import.meta.dirname, '../..');
const corpus = (file: string) => join(root, 'corpus/files/poi', file);

async function open(page: Page, url: string) {
  await page.goto(`/harness.html?file=${encodeURIComponent(url)}&theme=light`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp)).toMatchObject({ status: 'loaded', kind: 'doc' });
  await expect(page.locator('.dp-docx__page').first()).toBeVisible();
  await expect(page.locator('.dp-message--error')).toHaveCount(0);
}

const pages = (page: Page) => page.locator('.dp-docx__page');

test('the demo .doc lays out as Word pages with headings, lists, links, notes, pictures and a landscape table', async ({ page }) => {
  await open(page, '/samples/report.doc');
  expect(await pages(page).count()).toBeGreaterThanOrEqual(4);
  const first = pages(page).first();
  // The title, and the header that repeats it.
  await expect(first.getByText('Project Phoenix').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Summary' }).first()).toBeVisible();
  // Lists keep their bullets; links their targets.
  await expect(page.getByText('Word, Excel and PDF files now preview in the browser.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'example.com' })).toHaveAttribute('href', 'https://example.com/');
  // Pictures from the Data stream.
  expect(await page.locator('.dp-docx__page img').count()).toBeGreaterThanOrEqual(1);
  // The landscape section's table, one table with all its rows.
  const wide = page.locator('table', { hasText: 'Documents opened' });
  await expect(wide).toHaveCount(1);
  await expect(wide.locator('tr')).toHaveCount(4);
  await expect(wide.locator('tr').first().locator('td')).toHaveCount(8);
});

const CORPUS: Array<[file: string, check: (page: Page) => Promise<void>]> = [
  [
    'simple-table.doc',
    async (page) => {
      const t = page.locator('.dp-docx__page table');
      await expect(t.locator('tr')).toHaveCount(2);
      await expect(t.locator('td', { hasText: 'Cell 2,3' })).toHaveCount(1);
      await expect(page.getByText('This text is below the table.')).toBeVisible();
    },
  ],
  [
    'table-merges.doc',
    async (page) => {
      await expect(page.locator('td[colspan="3"]', { hasText: 'A' })).toHaveCount(1);
      await expect(page.locator('td[colspan="5"]', { hasText: 'K' })).toHaveCount(1);
    },
  ],
  [
    'innertable.doc',
    async (page) => {
      await expect(page.locator('.dp-docx__page table table td', { hasText: '4' })).toHaveCount(1);
    },
  ],
  [
    'Lists.doc',
    async (page) => {
      await expect(page.getByText('2.2.2.1.', { exact: true })).toBeVisible();
      await expect(page.getByText('OL 2.2.2.1')).toBeVisible();
    },
  ],
  [
    'ThreeColHeadFoot.doc',
    async (page) => {
      await expect(pages(page)).toHaveCount(2);
      await expect(page.getByText('This is page two.', { exact: false })).toBeVisible();
    },
  ],
  [
    'footnote.doc',
    async (page) => {
      await expect(page.getByText('Test text')).toBeVisible();
      await expect(page.locator('.dp-docx__noteref', { hasText: '1' }).first()).toBeVisible();
    },
  ],
  [
    'hyperlink.doc',
    async (page) => {
      await expect(page.getByRole('link', { name: 'Hyperlink text' })).toHaveAttribute('href', 'http://testuri.org/');
    },
  ],
  [
    'PngPicture.doc',
    async (page) => {
      const img = page.locator('.dp-docx__page img').first();
      await expect(img).toBeVisible();
      expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    },
  ],
  [
    'HeaderFooterUnicode.doc',
    async (page) => {
      await expect(page.getByText("L'Avare ou l'École du mensonge")).toBeVisible();
      await expect(page.getByText('EUR - €')).toBeVisible();
    },
  ],
  [
    'Bug47286.doc',
    async (page) => {
      // Fast-saved: the text comes through the piece table.
      await expect(page.getByText('АНКЕТА ДЛЯ ПОЛУЧЕНИЯ')).toBeVisible();
    },
  ],
];

for (const [file, check] of CORPUS) {
  test(`${file} renders as Word pages`, async ({ page }) => {
    test.skip(!existsSync(corpus(file)), 'corpus not downloaded');
    await open(page, `/corpus/poi/${file}`);
    await check(page);
  });
}

test('search finds .doc text', async ({ page }) => {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/report.doc')}&theme=light&ui=custom`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
  const bar = page.getByRole('toolbar', { name: 'Custom controls' });
  await bar.getByRole('searchbox', { name: 'Search' }).fill('landscape');
  await expect(bar.locator('.custom__count')).toHaveText(/^1\/\d+$/);
});
