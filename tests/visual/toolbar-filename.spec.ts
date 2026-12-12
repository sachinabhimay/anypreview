import { join } from 'node:path';
import { expect, test, type Page } from './fixtures/test';

/** A long file name in a narrow toolbar: the stem is cut with an ellipsis, the extension stays, and the title has it all. */

const LONG = 'quarterly-financial-report-for-the-board-final-version.pdf';

async function open(page: Page, width: number, query = '') {
  await page.setViewportSize({ width, height: 700 });
  // Serve the report PDF under a long name.
  await page.route(`**/samples/${LONG}`, (route) => route.fulfill({ path: join(import.meta.dirname, '../../apps/demo/public/samples/report.pdf'), contentType: 'application/pdf' }));
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${LONG}`)}&theme=light&toolbar=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
}

const name = (page: Page) => page.locator('.dp-toolbar__name');

test('narrow: the stem is shortened and the extension stays visible', async ({ page }) => {
  await open(page, 420);
  await expect(name(page)).toHaveText(LONG);
  await expect(name(page)).toHaveAttribute('title', LONG);
  const stem = name(page).locator('.dp-toolbar__stem');
  const ext = name(page).locator('.dp-toolbar__ext');
  await expect(ext).toHaveText('.pdf');
  // The stem overflows (and shows an ellipsis); the extension is whole and inside the toolbar.
  expect(await stem.evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis')).toBe(true);
  expect(await ext.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const bar = (await page.locator('.dp-toolbar').boundingBox())!;
  const box = (await ext.boundingBox())!;
  expect(box.width).toBeGreaterThan(10);
  expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width);
});

test('wide: the whole name shows', async ({ page }) => {
  await open(page, 1500);
  expect(
    await name(page)
      .locator('.dp-toolbar__stem')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});

test('right to left: the extension still follows the stem of a left-to-right name', async ({ page }) => {
  await open(page, 420, '&lang=pseudo-rtl');
  const stem = (await name(page).locator('.dp-toolbar__stem').boundingBox())!;
  const ext = (await name(page).locator('.dp-toolbar__ext').boundingBox())!;
  expect(ext.x).toBeGreaterThan(stem.x);
});
