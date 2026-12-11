import { expect, test, type Page } from './fixtures/test';
import { waitForStable } from './fixtures/settle';

/** Large text and tables: windowed views keep the DOM small; search, line numbers and copy still work. */

async function open(page: Page, file: string) {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await page.waitForFunction(() => !document.querySelector('.dp-spinner') && !/Preparing viewer/.test(document.querySelector('.dp-body')?.textContent ?? ''), null, { timeout: 25_000 });
  await waitForStable(page);
}

test('large log: 100,000 lines with only a few blocks in the DOM', async ({ page }) => {
  await open(page, 'large.log');
  await expect(page.locator('.dp-subbar')).toContainText('100,001 lines');
  expect(await page.locator('.dp-code .line').count()).toBeLessThanOrEqual(1500);
  // The scroll area is as tall as all lines.
  const height = await page.evaluate(() => document.querySelector('.dp-body')!.scrollHeight);
  expect(height).toBeGreaterThan(100_000 * 20);

  // Search finds the single line deep in the file and brings it into view, with its line number.
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('quokka-17');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
  // Line numbers are a CSS counter reset per block; the line's number is block start + position.
  const lineNo = await page.evaluate(async () => {
    for (let i = 0; i < 50; i++) {
      const line = [...document.querySelectorAll('.dp-code .line')].find((l) => l.textContent!.includes('quokka-17'));
      if (line) {
        const block = line.closest<HTMLElement>('[data-block]')!;
        const reset = Number(block.style.counterReset.split(' ')[1]);
        return reset + [...block.children].indexOf(line) + 1;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  });
  expect(lineNo).toBe(77777);
  expect(await page.locator('.dp-code .line').count()).toBeLessThanOrEqual(1500);
});

test('large CSV: 100,000 rows, fixed columns, windowed rows, search across all of them', async ({ page }) => {
  await open(page, 'large.csv');
  await expect(page.locator('.dp-subbar')).toContainText('100,000 rows');
  expect(await page.locator('.dp-table tbody tr th.dp-table__rownum').count()).toBeLessThanOrEqual(600);
  await expect(page.locator('.dp-table')).toHaveCSS('table-layout', 'fixed');

  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('Quentin Quokka');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
  await expect(page.locator('tr', { hasText: 'Quentin Quokka' }).locator('th')).toHaveText('64321', { timeout: 10_000 });
  // Deep in the table the column header is still in view (the table area scrolls, not the page).
  const head = await page.locator('.dp-table thead th[scope="col"]').first().boundingBox();
  const area = await page.locator('.dp-table-scroll').boundingBox();
  expect(Math.abs(head!.y - area!.y)).toBeLessThan(2);

  // Column widths don't change as other rows mount.
  const w1 = await page.locator('.dp-table col').nth(2).evaluate((c) => (c as HTMLElement).style.width);
  await page.evaluate(() => (document.querySelector('.dp-table-scroll')!.scrollTop = 0));
  // The first rows mount again at the top.
  await expect(page.locator('.dp-table tbody tr').first()).toBeInViewport();
  await waitForStable(page, 300);
  expect(await page.locator('.dp-table col').nth(2).evaluate((c) => (c as HTMLElement).style.width)).toBe(w1);
});

test('small files keep the plain, unwindowed views', async ({ page }) => {
  await open(page, 'people.csv');
  await expect(page.locator('.dp-table')).not.toHaveAttribute('data-virtual', 'true');
  await open(page, 'app.ts');
  await expect(page.locator('.dp-code__block')).toHaveCount(0);
});
