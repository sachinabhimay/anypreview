import { expect, test, type Page } from '@playwright/test';

/** Large Office and CSV files parse in a worker; the viewer falls back to the main thread when needed. */

async function open(page: Page, file: string, query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
}

const workerScripts = (page: Page) => page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /parse\.worker/.test(e.name)).length);

/** The longest main-thread task (Long Tasks API, Chromium) from page start until the grid shows. */
async function longestTask(page: Page, query: string) {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/large.xlsx')}&theme=light${query}`);
  await page.waitForFunction(() => !!document.querySelector('.dp-xl__grid td'), null, { timeout: 30_000 });
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let worst = 0;
        new PerformanceObserver((list) => list.getEntries().forEach((e) => (worst = Math.max(worst, e.duration)))).observe({ type: 'longtask', buffered: true });
        setTimeout(() => resolve(worst), 200);
      }),
  );
}

test('a large workbook is parsed in the worker and the page stays responsive', async ({ page }, info) => {
  await open(page, 'large.xlsx');
  await expect(page.locator('.dp-xl__grid td').first()).toBeVisible({ timeout: 20_000 });
  expect(await workerScripts(page)).toBeGreaterThan(0);

  test.skip(info.project.name !== 'chromium', 'the Long Tasks API is Chromium-only');
  // A single pair of timings is noise on a busy machine (other workers, GC): compare the best of
  // three runs each, interleaved so both see the same load.
  test.slow();
  let inPlace = Infinity;
  let inWorker = Infinity;
  for (let i = 0; i < 3; i++) {
    inPlace = Math.min(inPlace, await longestTask(page, '&workers=0'));
    inWorker = Math.min(inWorker, await longestTask(page, ''));
  }
  // Only copying the result back and drawing stay on the main thread.
  expect(inWorker).toBeLessThan(inPlace * 0.75);
});

test('large CSV parses in the worker', async ({ page }) => {
  await open(page, 'large.csv');
  await expect(page.locator('.dp-subbar')).toContainText('100,000 rows', { timeout: 20_000 });
  expect(await workerScripts(page)).toBeGreaterThan(0);
});

test('small files parse in place (no worker)', async ({ page }) => {
  await open(page, 'budget.xlsx');
  await expect(page.locator('.dp-xl__grid td').first()).toBeVisible({ timeout: 20_000 });
  expect(await workerScripts(page)).toBe(0);
});

test('workers off, or a worker that cannot load, still opens the document', async ({ page }) => {
  await open(page, 'large.csv', '&workers=0');
  await expect(page.locator('.dp-subbar')).toContainText('100,000 rows', { timeout: 20_000 });
  expect(await workerScripts(page)).toBe(0);

  await open(page, 'large.csv', '&workers=broken');
  await expect(page.locator('.dp-subbar')).toContainText('100,000 rows', { timeout: 20_000 });
});

test('a large workbook opens on its first sheet; other sheets are read in the worker when their tab is opened', async ({ page }) => {
  await open(page, 'sheets.xlsx', '&toolbar=1');
  await expect(page.locator('.dp-xl__grid td', { hasText: 'Orders by year' })).toBeVisible({ timeout: 20_000 });
  expect(await workerScripts(page)).toBeGreaterThan(0);
  // Tabs of sheets not read yet still show their colours.
  await expect(page.getByRole('tab', { name: 'Orders 2026' })).toHaveAttribute('style', /--dp-tab-color: #70ad47/);

  await page.getByRole('tab', { name: 'Orders 2026' }).click();
  await expect(page.locator('.dp-xl__grid td', { hasText: 'Customer 1' }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('Zelda Zebra');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });

  // A sheet already read opens at once.
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Summary' }).click();
  await expect(page.locator('.dp-xl__grid td', { hasText: 'Orders by year' })).toBeVisible();
  await page.getByRole('tab', { name: 'Orders 2025' }).click();
  await expect(page.locator('.dp-xl__grid td', { hasText: 'Customer 1' }).first()).toBeVisible({ timeout: 20_000 });
});

test('a multi-sheet workbook still switches sheets when the worker cannot load', async ({ page }) => {
  for (const query of ['&workers=0', '&workers=broken']) {
    await open(page, 'sheets.xlsx', query);
    await expect(page.locator('.dp-xl__grid td', { hasText: 'Orders by year' })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('tab', { name: 'Orders 2026' }).click();
    await expect(page.locator('.dp-xl__grid td', { hasText: 'Customer 1' }).first()).toBeVisible({ timeout: 20_000 });
  }
});
