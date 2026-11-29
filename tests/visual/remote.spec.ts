import { expect, test, type Page } from '@playwright/test';

/**
 * Large PDFs from a URL are read in pieces with HTTP range requests: the viewer opens after
 * fetching a fraction of the file, more is fetched as pages are needed, and features that need
 * everything (search, download) still work.
 */
const SIZE = 2_001_461; // apps/demo/public/samples/long.pdf

/** Bytes of long.pdf received, and the Range headers asked for. */
function watch(page: Page) {
  const seen = { bytes: 0, ranges: [] as string[], full: 0 };
  page.on('requestfinished', async (req) => {
    if (!req.url().endsWith('/samples/long.pdf')) return;
    const range = (await req.allHeaders())['range'];
    if (range) seen.ranges.push(range);
    else seen.full++;
    const res = await req.response();
    const body = res ? await res.body().catch(() => undefined) : undefined;
    seen.bytes += body?.length ?? 0;
  });
  return seen;
}

async function open(page: Page, query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/long.pdf')}&theme=light&toolbar=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await page.waitForFunction(() => !!document.querySelector('.dp-pdf__page canvas[width]:not([width="0"])'), null, { timeout: 25_000 });
}

test('a large PDF from a URL opens after fetching only part of it', async ({ page }) => {
  const seen = watch(page);
  await open(page);
  await expect(page.locator('.dp-toolbar__meta')).toHaveText('of 500');
  await expect(page.locator('.dp-pdf__page').first()).toContainText('page 1 of 500');
  expect(seen.full, 'no request for the whole file').toBe(0);
  expect(seen.ranges[0]).toBe('bytes=0-65535');
  expect(seen.bytes).toBeLessThan(SIZE / 2);

  // Jumping far ahead fetches that part and draws the page.
  await page.locator('.dp-toolbar__page-input').fill('400');
  await page.keyboard.press('Enter');
  await expect(page.locator('.dp-pdf__page[data-page-number="400"]')).toContainText('page 400 of 500', { timeout: 20_000 });
  expect(seen.full).toBe(0);
});

test('search over a remote PDF reads its text on first use and finds undrawn pages', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('zanzibarite');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 30_000 });
  await expect(page.locator('.dp-toolbar__page-input')).toHaveValue('437', { timeout: 10_000 });
});

test('download fetches the whole remote file', async ({ page }) => {
  await open(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download' }).click()]);
  const path = await download.path();
  const { statSync } = await import('node:fs');
  expect(statSync(path!).size).toBe(SIZE);
});

test('range requests can be turned off', async ({ page }) => {
  const seen = watch(page);
  await open(page, '&ranges=0');
  await expect(page.locator('.dp-toolbar__meta')).toHaveText('of 500');
  expect(seen.ranges).toEqual([]);
  expect(seen.full).toBe(1);
});
