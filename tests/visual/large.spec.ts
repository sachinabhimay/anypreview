import { expect, test, type Page } from './fixtures/test';

/**
 * Large documents: only pages near the view are drawn, memory stays bounded, and navigation,
 * search and printing still cover the whole document.
 */

// These tests check the background pass over a whole file (as for File objects and small URLs);
// remote.spec.ts covers large PDFs read in pieces with range requests.
async function open(page: Page, file: string, query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1&ranges=0${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await page.waitForFunction(() => !document.querySelector('.dp-spinner') && !!document.querySelector('.dp-pdf__page canvas[width]:not([width="0"])'), null, { timeout: 25_000 });
}

/** Pages currently holding a bitmap. */
const drawn = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>('.dp-pdf__page canvas')].filter((c) => c.width > 0).length);

test('long PDF: all 500 pages are laid out, but only a few are drawn at a time', async ({ page }) => {
  await open(page, 'long.pdf');
  await expect(page.locator('.dp-pdf__page')).toHaveCount(500);
  await expect(page.locator('.dp-toolbar__meta')).toHaveText('of 500');
  expect(await drawn(page)).toBeLessThanOrEqual(6);

  // Jump to the middle: pages there are drawn, the first ones are released.
  await page.locator('.dp-toolbar__page-input').fill('250');
  await page.keyboard.press('Enter');
  await expect(page.locator('.dp-pdf__page[data-page-number="250"] canvas')).not.toHaveAttribute('width', '0');
  await expect.poll(() => page.evaluate(() => (document.querySelector('.dp-pdf__page[data-page-number="1"] canvas') as HTMLCanvasElement).width)).toBe(0);
  expect(await drawn(page)).toBeLessThanOrEqual(8);
  await expect(page.locator('.dp-toolbar__page-input')).toHaveValue('250');
  // Every 50th page is landscape: once the background pass has read it, its placeholder has that
  // shape even though it has never been drawn.
  await expect
    .poll(async () => {
      const box = await page.locator('.dp-pdf__page[data-page-number="300"]').boundingBox();
      return box!.width > box!.height;
    }, { timeout: 20_000 })
    .toBe(true);
  expect(await page.evaluate(() => (document.querySelector('.dp-pdf__page[data-page-number="300"] canvas') as HTMLCanvasElement).width)).toBe(0);
});

test('long PDF: search counts matches on pages that are not drawn and jumps to them', async ({ page }) => {
  await open(page, 'long.pdf');
  // No wait for the background text pass: the search status below is polled until the count is in.
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('zanzibarite');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 20_000 });
  await expect(page.locator('.dp-toolbar__page-input')).toHaveValue('437', { timeout: 10_000 });
  // The match is highlighted once its page is drawn.
  await expect.poll(() => page.evaluate(() => [...((CSS as unknown as { highlights: Map<string, { size: number }> }).highlights.values())].reduce((n, h) => n + h.size, 0))).toBeGreaterThan(0);

  // A common phrase: 500 headers × 1 + 500 footers, all counted though few pages are drawn.
  await page.locator('.dp-search__input').fill('of 500');
  await expect(page.locator('.dp-search__status')).toHaveText(/ of 1000$/, { timeout: 20_000 });
});
