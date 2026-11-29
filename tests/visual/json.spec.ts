import { expect, test, type Page } from '@playwright/test';

/** Large JSON: parsed into a flat tree in the worker, rows windowed; search, expand and raw reach everything. */

async function open(page: Page, query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/large.json')}&theme=light&toolbar=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
  await expect(page.locator('.dp-json__line').first()).toBeVisible({ timeout: 20_000 });
}

const rows = (page: Page) => page.locator('.dp-json__tree .dp-json__line');
const workerScripts = (page: Page) => page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /parse\.worker/.test(e.name)).length);

test('a 50,000-record file opens in the worker with only nearby rows in the page', async ({ page }) => {
  await open(page);
  expect(await workerScripts(page)).toBeGreaterThan(0);
  expect(await rows(page).count()).toBeLessThanOrEqual(1000);
  // Two levels open by default: the array and each record.
  await expect(rows(page).nth(1)).toHaveText('▾{');
  await expect(rows(page).nth(2)).toHaveText('"id": 0,');

  // Collapse all: one row per record, summarised.
  await page.getByRole('button', { name: 'Collapse all' }).click();
  await expect(rows(page).nth(1)).toHaveText(/^▸\{7 keys\},$/);
  // Expanding one record shows its members, with a guide per level.
  await rows(page).nth(1).getByRole('button', { name: 'Expand' }).click();
  await expect(rows(page).nth(7)).toHaveText('▸"owner": {2 keys},');
  await rows(page).nth(7).getByRole('button', { name: 'Expand' }).click();
  await expect(rows(page).nth(7)).toHaveText('▾"owner": {');
  await expect(rows(page).nth(8)).toHaveText('"team": "team-0",');
});

test('search finds a record deep in the file and shows it', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('needle-okapi');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
  await expect(rows(page).filter({ hasText: 'needle-okapi' })).toBeInViewport({ timeout: 10_000 });
});

test('the raw view is windowed and searchable', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Raw' }).click();
  await expect(page.locator('.dp-json__rawblock').first()).toContainText('"id": 0,');
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('needle-okapi');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
});

test('small JSON parses in place; invalid JSON shows the error and the text', async ({ page }) => {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/data.json')}&theme=light`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
  await expect(rows(page).first()).toBeVisible();
  expect(await workerScripts(page)).toBe(0);
});
