import { expect, test, type Page } from '@playwright/test';

/**
 * Long Word documents draw only the pages near the view; navigation, search, the outline,
 * thumbnails, links and printing still reach every page.
 */

async function open(page: Page) {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/long.docx')}&theme=light&toolbar=1`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
  await expect(page.locator('.dp-docx__page[data-drawn]').first()).toBeVisible({ timeout: 20_000 });
}

const frames = (page: Page) => page.locator('.dp-docx__pages > .dp-docx__pagerow > .dp-docx__page');
const drawn = (page: Page) => page.locator('.dp-docx__pages > .dp-docx__pagerow > .dp-docx__page[data-drawn]');
const pageAt = (page: Page, n: number) => page.locator(`.dp-docx__pagerow[data-block="${n - 1}"] > .dp-docx__page`);

test('a long document keeps every page frame but draws only those near the view', async ({ page }) => {
  await open(page);
  const count = await frames(page).count();
  expect(count).toBeGreaterThan(150);
  expect(await drawn(page).count()).toBeLessThan(12);
  await page.getByRole('textbox', { name: 'Page number' }).fill('150');
  await page.keyboard.press('Enter');
  await expect(pageAt(page, 150)).toHaveAttribute('data-drawn', /.*/, { timeout: 10_000 });
  await expect(pageAt(page, 150)).toBeInViewport();
  await expect(pageAt(page, 1)).not.toHaveAttribute('data-drawn');
  expect(await drawn(page).count()).toBeLessThan(12);
});

test('search counts every page and brings a far match into view', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('needle-wombat');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
  await expect(page.locator('.dp-docx__page[data-drawn]', { hasText: 'needle-wombat' })).toBeInViewport({ timeout: 10_000 });
  // Paragraphs split across pages count once: text clipped away on a page is not that page's.
  await page.locator('.dp-search__input').fill('paragraph 4.');
  await expect(page.locator('.dp-search__status')).toHaveText(/ of 120$/, { timeout: 15_000 });
  await page.locator('.dp-search__input').fill('paragraph 8.');
  await expect(page.locator('.dp-search__status')).toHaveText(/ of 120$/, { timeout: 15_000 });
});

test('the outline lists every chapter with its page and goes there', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Toggle side panel' }).click();
  await page.getByRole('tab', { name: 'Outline' }).click();
  const entry = page.locator('.dp-outline__title', { hasText: /^Chapter 100$/ });
  await expect(entry).toBeVisible({ timeout: 10_000 });
  await entry.click();
  await expect(page.locator('.dp-docx__page[data-drawn] [role="heading"]', { hasText: /^Chapter 100$/ })).toBeInViewport({ timeout: 10_000 });
});

test('thumbnails are drawn for pages that are not', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Toggle side panel' }).click();
  const list = page.getByRole('list', { name: 'Pages' });
  const thumb = list.locator('.dp-thumb').nth(159);
  await thumb.scrollIntoViewIfNeeded();
  await expect(thumb.locator('.dp-docx__page')).toContainText('Chapter', { timeout: 10_000 });
  await expect(pageAt(page, 160)).not.toHaveAttribute('data-drawn');
});

test('a link to a bookmark on a page that is not drawn goes there', async ({ page }) => {
  await open(page);
  await page.getByRole('link', { name: 'Go to chapter 110' }).click();
  await expect(page.locator('.dp-docx__page[data-drawn] [role="heading"]', { hasText: /^Chapter 110$/ })).toBeInViewport({ timeout: 10_000 });
});
