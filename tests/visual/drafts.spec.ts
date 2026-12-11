import { expect, test, type Page } from './fixtures/test';
import { waitForStable } from './fixtures/settle';

/**
 * Drafts (E5): with a draft store (here the IndexedDB one), unsaved changes survive a reload and are
 * offered back; saving, discarding or undoing removes them; a draft is only offered for the same file.
 */

async function open(page: Page, file = 'people.csv', query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1&edit=1&mode=edit&drafts=idb${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
}
const cell = (page: Page, r: number, c: number) => page.locator(`.dp-table td[data-cell="${r},${c}"]`);
const bar = (page: Page) => page.getByRole('status').filter({ hasText: 'You have unsaved changes from' });
/** Wait until the draft has been written (the store writes after a short pause). */
const draftCount = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const r = indexedDB.open('anypreview-test-drafts', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('drafts');
        r.onsuccess = () => {
          const q = r.result.transaction('drafts').objectStore('drafts').count();
          q.onsuccess = () => {
            r.result.close();
            resolve(q.result);
          };
        };
      }),
  );

test.beforeEach(async ({ page }) => {
  await page.goto('/harness.html');
  await page.evaluate(() => new Promise((resolve) => (indexedDB.deleteDatabase('anypreview-test-drafts').onsuccess = resolve)));
});

async function editCity(page: Page, value: string) {
  await cell(page, 0, 3).click();
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect.poll(() => draftCount(page)).toBe(1);
}

test('unsaved changes survive a reload and can be restored, then saved', async ({ page }) => {
  await open(page);
  await editCity(page, 'Paris');
  await page.reload();
  await page.waitForFunction(() => window.__dp?.status === 'loaded');
  await expect(bar(page)).toBeVisible();
  // Never applied without asking.
  await expect(cell(page, 0, 3)).toHaveText('London');
  await bar(page).getByRole('button', { name: 'Restore' }).click();
  await expect(cell(page, 0, 3)).toHaveText('Paris');
  await expect(page.locator('.dp-toolbar__status')).toHaveText('Unsaved changes');
  // Restored changes are ordinary changes: undo works.
  await page.locator('.dp-table').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 0, 3)).toHaveText('London');
  await page.keyboard.press('ControlOrMeta+y');

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.dp-toolbar__status')).toHaveText('Saved');
  await expect.poll(() => draftCount(page)).toBe(0);
  await page.reload();
  await page.waitForFunction(() => window.__dp?.status === 'loaded');
  await expect(page.locator('.dp-table')).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
});

test('Discard removes the draft', async ({ page }) => {
  await open(page);
  await editCity(page, 'Paris');
  await page.reload();
  await bar(page).getByRole('button', { name: 'Discard' }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect.poll(() => draftCount(page)).toBe(0);
  await expect(cell(page, 0, 3)).toHaveText('London');
});

test('undoing every change removes the draft', async ({ page }) => {
  await open(page);
  await editCity(page, 'Paris');
  await page.locator('.dp-table').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => draftCount(page)).toBe(0);
});

test('a draft is offered only for the same file', async ({ page }) => {
  await open(page, 'people.csv', '&docid=shared');
  await editCity(page, 'Paris');
  // Same document id, different bytes: no offer.
  await open(page, 'inventory.tsv', '&docid=shared');
  await expect(page.locator('.dp-table')).toBeVisible();
  // Nothing to wait for when no offer comes: let the page settle (the offer would show by then).
  await waitForStable(page);
  await expect(bar(page)).toHaveCount(0);
});

test('PDF form values come back from a draft', async ({ page }) => {
  await open(page, 'form.pdf');
  await page.waitForFunction(() => document.querySelector('.dp-pdf__page')?.getAttribute('data-state') === 'drawn');
  await page.locator('.annotationLayer [data-element-id="9R"]').fill('Grace Hopper');
  await expect.poll(() => draftCount(page)).toBe(1);
  await page.reload();
  await bar(page).getByRole('button', { name: 'Restore' }).click();
  await expect(page.locator('.annotationLayer [data-element-id="9R"]')).toHaveValue('Grace Hopper');
});

test('without a draft store nothing is written to the browser', async ({ page }) => {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/people.csv')}&theme=light&toolbar=1&edit=1&mode=edit`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded');
  await cell(page, 0, 3).click();
  await page.keyboard.type('Paris');
  await page.keyboard.press('Enter');
  await expect(cell(page, 0, 3)).toHaveText('Paris');
  // A fixed wait on purpose: this checks that nothing is written, so there is no signal to wait for.
  // Drafts are written 1 s after the last edit (drafts.delay); wait past that.
  await page.waitForTimeout(1500);
  const names = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(names).not.toContain('anypreview-test-drafts');
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
});
