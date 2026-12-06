import { expect, test, type Page } from '@playwright/test';

/** RTF is read by our own parser into the Word model and laid out by the Word renderer. */

async function open(page: Page, file = 'rich.rtf', query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light${query}`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp)).toMatchObject({ status: 'loaded', kind: 'rtf' });
  await expect(page.locator('.dp-docx__page').first()).toBeVisible();
}

const pages = (page: Page) => page.locator('.dp-docx__page');

test('the RTF sample lays out as Word pages with lists, a merged table, a picture and links', async ({ page }) => {
  await open(page);
  await expect(pages(page)).toHaveCount(2);
  await expect(page.locator('.dp-docx__notice')).toHaveCount(0);
  await expect(page.locator('.dp-message--error')).toHaveCount(0);

  const first = pages(page).first();
  await expect(first.getByText('Rich Text Format sample')).toBeVisible();
  await expect(first.getByText('AnyPreview – RTF sample')).toBeVisible();
  await expect(first.getByText('Page 1 of 2')).toBeVisible();
  // The unknown {\*\…} destination is skipped.
  await expect(page.getByText('must never appear')).toHaveCount(0);

  const table = first.locator('table').first();
  await expect(table.locator('td[colspan="2"]', { hasText: 'Sales' })).toHaveCount(1);
  await expect(table.locator('td[rowspan="2"]', { hasText: 'Merged down two rows' })).toHaveCount(1);

  const img = page.locator('.dp-docx__page img').first();
  await expect(img).toBeVisible();
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(600);
  await expect(page.getByRole('link', { name: 'AnyPreview on GitHub' })).toHaveAttribute('href', 'https://github.com/sachinabhimay/anypreview');
  await expect(page.getByText('Привет, мир!')).toBeVisible();
  await expect(page.getByText('日本語', { exact: false })).toBeVisible();

  await expect(first).toHaveScreenshot('rtf-page-1.png');
  await pages(page).nth(1).scrollIntoViewIfNeeded();
  await expect(pages(page).nth(1)).toHaveScreenshot('rtf-page-2.png');
});

test('search finds text decoded from code-page bytes', async ({ page }) => {
  await open(page, 'rich.rtf', '&toolbar=1');
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('Привет');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
});

test('RTF written by macOS opens', async ({ page }) => {
  await open(page, 'textutil.rtf');
  await expect(page.getByText('Quarterly report')).toBeVisible();
  await expect(page.locator('.dp-docx__page table td', { hasText: 'North' })).toHaveCount(1);
});
