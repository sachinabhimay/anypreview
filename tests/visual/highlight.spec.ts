import { expect, test, type Page } from '@playwright/test';

/** Large code files are highlighted block by block in a worker; the view stays windowed. */

async function open(page: Page, query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/large.ts')}&theme=light&toolbar=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
}

const highlightedBlock = (page: Page, b: number) => page.locator(`.dp-code [data-block="${b}"] .line span[style]`).first();
const workerScripts = (page: Page) => page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /highlight\.worker/.test(e.name)).length);
/** The colours of the first token on line `n` (1-based), from the block it is in. */
const lineStyle = (page: Page, n: number) =>
  page.evaluate((n) => {
    const block = document.querySelector(`.dp-code [data-block="${Math.floor((n - 1) / 500)}"]`);
    const line = block?.querySelectorAll('.line')[(n - 1) % 500];
    return line?.querySelector('span[style]')?.getAttribute('style') ?? null;
  }, n);

test('a 30,000-line file is highlighted in a worker, carrying state across blocks', async ({ page }) => {
  await open(page);
  await expect(highlightedBlock(page, 0)).toBeVisible({ timeout: 20_000 });
  expect(await workerScripts(page)).toBeGreaterThan(0);
  await expect(page.locator('.dp-subbar')).toContainText('30,003 lines');
  // Windowed: only blocks near the view are in the page.
  expect(await page.locator('.dp-code .line').count()).toBeLessThanOrEqual(2000);

  // Line 501 opens the second block inside a comment begun on line 497: it is coloured as a comment.
  // Bring the boundary between the blocks to the middle of the view, so both blocks are mounted.
  await page.locator('.dp-code [data-block="1"]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.locator('.dp-body').evaluate((el) => (el.scrollTop -= el.clientHeight / 2));
  await expect(highlightedBlock(page, 1)).toBeAttached({ timeout: 20_000 });
  const comment = await lineStyle(page, 497);
  expect(comment).toBeTruthy();
  expect(await lineStyle(page, 501)).toBe(comment);
  expect(await lineStyle(page, 503)).not.toBe(comment);
});

test('search finds text deep in a highlighted file and shows it highlighted', async ({ page }) => {
  await open(page);
  await expect(highlightedBlock(page, 0)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('needle-pangolin');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
  const line = page.locator('.dp-code .line', { hasText: 'needle-pangolin' });
  await expect(line).toBeInViewport({ timeout: 10_000 });
  await expect(line.locator('span[style]').first()).toBeAttached({ timeout: 20_000 });
});

test('large files are still highlighted without a worker, or when it cannot load', async ({ page }) => {
  for (const query of ['&workers=0', '&workers=broken']) {
    await open(page, query);
    await expect(highlightedBlock(page, 0)).toBeVisible({ timeout: 20_000 });
    expect(await workerScripts(page)).toBe(0);
  }
});
