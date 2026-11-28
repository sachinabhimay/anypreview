import { expect, test, type Page } from '@playwright/test';

/** Very wide sheets mount only the columns near the view; scrolling, keys and search reach the rest. */

async function open(page: Page) {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/wide.xlsx')}&theme=light&toolbar=1`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
  await expect(page.locator('td[data-cell="1,0"]')).toBeVisible({ timeout: 20_000 });
}

const headers = (page: Page) => page.locator('.dp-xl__colhead');
const scroller = (page: Page) => page.locator('.dp-xl__scroll');

test('a 3,000-column sheet mounts only the columns near the view, at full width', async ({ page }) => {
  await open(page);
  expect(await headers(page).count()).toBeLessThan(200);
  await expect(headers(page).first()).toHaveText('A');
  await expect(page.locator('.dp-xl__colhead', { hasText: /^DKJ$/ })).toHaveCount(0);
  // The grid is as wide as every column, so the scroll bar is honest.
  const width = await scroller(page).evaluate((el) => el.scrollWidth);
  expect(width).toBeGreaterThan(3000 * 60);

  // Scrolled to the far right: the last columns mount, the frozen first column stays.
  await scroller(page).evaluate((el) => (el.scrollLeft = el.scrollWidth));
  await expect(page.locator('.dp-xl__colhead', { hasText: /^DKJ$/ })).toHaveCount(1);
  await expect(headers(page).first()).toHaveText('A');
  await expect(page.locator('td[data-cell="1,0"]')).toBeVisible();
  expect(await headers(page).count()).toBeLessThan(200);
});

test('a merge far to the right is drawn whole', async ({ page }) => {
  await open(page);
  // Columns BEG…BEJ (1500…1503), rows 5…6.
  await page.locator('.dp-xl__grid').focus();
  await scroller(page).evaluate((el) => {
    const col = el.querySelector('col[data-col="1"]') as HTMLElement;
    el.scrollLeft = 1500 * parseFloat(col.style.width) - 200;
  });
  const merged = page.locator('td[data-cell="4,1500"]');
  await expect(merged).toHaveAttribute('colspan', '4');
  await expect(merged).toHaveAttribute('rowspan', '2');
});

test('keys and search reach cells in columns that are not mounted', async ({ page }) => {
  await open(page);
  const grid = page.locator('.dp-xl__grid');
  await grid.focus();
  // Ctrl/Cmd + Right jumps to the last filled column and brings it into view.
  await page.keyboard.press('ControlOrMeta+ArrowRight');
  await expect(grid).toHaveAttribute('aria-activedescendant', /-c0-2999$/);
  await expect(page.locator('td[data-cell="0,2999"]')).toBeInViewport();

  await page.keyboard.press('ControlOrMeta+ArrowLeft');
  await expect(page.locator('td[data-cell="0,0"]')).toBeInViewport();
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('Xavier Xylophone');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
  await expect(page.locator('td[data-cell="39,2800"]')).toBeInViewport({ timeout: 10_000 });
});
